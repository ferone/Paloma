// Orchestration of the procurement price forecasts (Stage 8, S8-6): the backtest, the monthly live
// forecast and the live scoring of every line with a price run, each one export → run.py →
// storeResult → the procurement:forecasts artifact. The jobs (../jobs.ts) and the CLI (../cli.ts)
// call these; no HTTP read path does (they spawn Python). Decisions a reader must know:
// - Lines. A line's price run is its priceRunLine (feed wheat reads milling wheat; molasses and
//   ethanol read sugar) and only a line with a listed future has one (malt is a cost build-up:
//   ForecastLineError). Every run, setting, actual and vintage is filed under the run line.
// - The hand-off folder is deps.dataDir(line) — procDataDir(line), data/procurement/<database>/<line>/
//   — unless a caller passes `dir`. The export (export.ts) is rewritten before every command, so
//   Python always reads the store as of today; the RESULT files of earlier commands stay beside it.
// - Seams. The pipeline (runProcPipeline), the interpreter recorded before a RESULT names one, the
//   export and the folder are ForecastDeps: a caller's `deps`, else what __setForecastDepsForTests
//   set (for the jobs, which the registry starts with no way to hand them in), else the real ones.
// - Runs. createRun opens a run with the export's manifest and the requested params; the RESULT's
//   echo replaces both when storeResult completes it. A pipeline that rejects (no interpreter, a
//   crash, a timeout) or a RESULT that cannot be read fails the run here (failRun) and rethrows;
//   storeResult fails the run itself when it refuses a RESULT, storing nothing. The run's env names
//   the interpreter before Python starts (the RESULT's env, with the library versions, replaces it).
// - No origin, no Python. A hand-off without an origin (fewer than 96 months of contract history
//   with a value, or a gap inside the series: the manifest says which) never spawns Python. The
//   backtest records a succeeded run with no rows whose summary carries the manifest's sentence
//   ('needs 96 months of contract history; 95 available'), so a reader of the latest backtest finds
//   the state; the live forecast records nothing and answers the sentence.
// - The monthly gate of the live forecast: the origin due on an as-of is the last day of the month
//   before it (dueOrigin). The newest origin forecast is the later of settings
//   `procurement.forecast.lastOrigin.<line>.price_usd` and the newest live vintage of the line. When
//   it is the due origin the answer is 'already forecast for <origin>' unless forced; when it is
//   LATER than the due origin the answer is the same even when forced (an earlier as-of never stores
//   vintages for a past origin) — both before anything is exported or opened. When the store does
//   not hold the due month's last sessions yet (the export's newest origin is older), the answer is
//   'waiting for settles through <origin>' and nothing is stored: a vintage is permanent, so an
//   origin is never forecast late or backdated — a month the job missed is skipped for good. A
//   forecast RESULT holding a point at another origin than the one asked is refused inside
//   storeResult's transaction (nothing stored, the run failed, the month open). The gate is set only
//   after storeResult succeeds with the origin holding vintages (a RESULT without a point leaves the
//   month open) and never moves back. A forced re-run of the due origin stores a new run whose
//   vintages are all ignored (the first vintage stays).
// - One command per hand-off folder, across processes: runBacktest, runLiveForecast and the scoring
//   of a line take the folder's lock file (FOLDER_LOCK_FILE: the holder's pid, a token, the command)
//   after their early answers (already forecast, nothing due) and before the export or any run, and
//   remove it when they end, whatever happens. A lock whose process is alive refuses the command
//   with ForecastFolderBusyError (a JobBusyError naming the pid and the lock file): no run is opened
//   and no file written. A lock whose process has exited is cleared. The jobs' in-process exclusion
//   (jobs.ts) still keeps two forecast jobs of one server apart; the lock keeps a CLI command and a
//   job, or two commands, off the same folder. A pid the system has since given to another process
//   keeps a dead holder's lock 'alive': the busy message names the file to delete by hand.
// - Calibration: the live bands continue the conformal streams of the latest SUCCEEDED backtest
//   (`--calibration <its RESULT>`) only when the sidecar on disk (backtest_price_usd.aci.json) still
//   hashes to the calibrationSha256 that run stored; otherwise the models' own bands, said in the
//   outcome. run.py checks the RESULT–sidecar pair again.
// - The uncalibrated guard (Stage 10 decision 20; one guard here, so the job and the CLI share it): a
//   live forecast whose calibration hands nothing over (no stored backtest, a backtest without
//   conformal state, a sidecar that is missing or not the one its run stored) is NOT run unless the
//   caller passes `uncalibrated: true` (job params.uncalibrated, CLI uncalibrated=yes). It answers
//   state 'uncalibrated' with the reason and both ways out, after the export and the waiting state:
//   no run row, nothing stored, the gate not set (the month stays open until its last day, when the
//   due origin moves on and this one is lost for good). With `uncalibrated: true` the models' own
//   bands are stored with the calibration note, as Stage 8 stored them.
// - Live provenance: every vintage records modelVersion '<method>@lite(<library versions>)#<12 hex
//   of the RESULT params>' and inputHash 'sha256:<the six hand-off files, hashed before Python
//   starts>'.
// - Scoring: computeActuals (actuals.ts, the single actuals writer) first; then per line the vintages
//   that are due (repo.ts unscoredLive: an actual and no score, or a score on another actual) go to
//   live.csv with the STORED actuals of their months in actuals.csv, after the forecast inputs are
//   exported into the same folder (run.py score reads manifest.json too). A line with nothing due
//   creates no run and spawns nothing.
// - The artifact procurement:forecasts is rebuilt whole from the stored runs after every command
//   (every asset of FORECAST_LINE_BY_ASSET), so it never drops a line another command wrote.
// - Scored origins: the n of the ensemble's rmse row at RELIABILITY_HORIZON (expanding window), else
//   the futures benchmark's (it always runs); 0 for a backtest with no rows. A line's "latest
//   backtest" is its latest SUCCEEDED backtest run whatever it holds: a no-origin run supersedes an
//   older scored one, because it is what the current history allows.
import { createHash, randomBytes } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { getSetting, setSetting, writeArtifact } from '../../db/repo.js'
import { JobBusyError, type JobContext } from '../../jobs/registry.js'
import { ARTIFACTS, type ProcurementForecastLite, type ProcurementForecastsLite } from '../../../shared/artifacts.js'
import { addMonths, isCalendarDate, isProcCommodity, monthEnd, monthOf, type ForecastMethodId, type ProcCommodityId } from '../../../shared/procurement.js'
import {
  FIXED_WINDOW_MONTHS,
  FORECAST_LINE_BY_ASSET,
  HORIZONS,
  MIN_SCORED_ORIGINS,
  MIN_TRAIN_MONTHS,
  RELIABILITY_HORIZON,
  noOriginWarning,
  priceRunLine,
  type ForecastParams,
  type ForecastResultFile,
  type ForecastRun,
  type ForecastRunSummary,
  type ForecastWindow,
} from '../../../shared/procurement/forecast.js'
import type { AssetId } from '../../../shared/universe.js'
import { procDataDir, resolveProcPython, runProcPipeline } from '../python.js'
import { computeActuals, hasPriceRun, priceRunLines, type ActualsReport } from './actuals.js'
import { FORECAST_FILES, exportForecastInputs, exportScoreInputs, type ForecastExport, type ForecastFileKey, type ForecastInputManifest } from './export.js'
import {
  completeRun,
  createRun,
  failRun,
  gateByBucket,
  gateByHorizon,
  latestLiveOrigin,
  latestRun,
  readActuals,
  readLiveScores,
  readScores,
  storeResult,
  unscoredLive,
  type ForecastRunRecord,
  type StoreResultInput,
  type StoredResult,
  type UnscoredLive,
} from './repo.js'
import { targetRootOf, todayUtc } from './targets.js'

export { hasPriceRun, priceRunLines }

/** The only target this stage runs (facts §2.2). */
export const FORECAST_TARGET = 'price_usd' as const

/** The methods a lite run computes (ml/procurement/backtest.py LITE_METHODS): the four benchmarks, the four models, the ensemble. */
export const LITE_RUN_METHODS: readonly ForecastMethodId[] = ['naive', 'snaive', 'futures', 'wasde', 'ets', 'theta', 'arimax', 'lgbm', 'ensemble']

/** run.py's defaults (ml/procurement/backtest.py), recorded on a run before its RESULT echoes its own. */
export const DEFAULT_BUDGET_SEC = 1800
export const DEFAULT_REFIT = 12
export const DEFAULT_BOOTSTRAP = 1000
export const DEFAULT_SEED = 7

/** The lines `npm run proc:forecast|backtest|score` run without line=: the three whose contract history passes the 96-month floor (sugar's ICE history starts 2018-12). The jobs run every price-run line (priceRunLines()). */
export const DEFAULT_FORECAST_LINES: readonly ProcCommodityId[] = ['corn', 'milling_wheat', 'soymeal']

/** The conformal state run.py writes beside the backtest RESULT (ml/procurement/run.py CALIBRATION_FILE). */
export const CALIBRATION_FILE = 'backtest_price_usd.aci.json'

/** Pipeline timeouts: a backtest gets twice its budget plus ten minutes (the budget gates when a pass starts, not when it ends). */
export const FORECAST_TIMEOUT_MS = 15 * 60_000
export const SCORE_TIMEOUT_MS = 10 * 60_000
export const backtestTimeoutMs = (budgetSec: number): number => Math.min(2_147_483_647, Math.round((2 * budgetSec + 600) * 1000))

/** The settings key of a line's monthly gate: the last origin forecast. */
export const lastOriginKey = (line: ProcCommodityId): string => `procurement.forecast.lastOrigin.${line}.${FORECAST_TARGET}`

/** The command that fills a line's backtest (the empty states name it). */
export const backtestAction = (line: ProcCommodityId): string => `Run the backtest from Data Center → Jobs (procurement.backtest) or npm run proc:backtest -- line=${line}`
/** The command that fills a line's live forecast. */
export const liveAction = (line: ProcCommodityId): string =>
  `Run the live forecast from Data Center → Jobs (procurement.forecast) or npm run proc:forecast -- line=${line}, after a calibrated backtest (npm run proc:backtest -- line=${line})`

/** A line without a price run (no listed future), or an id that is not a line. */
export class ForecastLineError extends Error {}

/** The run line of `line` (priceRunLine); a ForecastLineError for an unknown id or a line without a listed future. */
export function requireRunLine(line: string): ProcCommodityId {
  if (!isProcCommodity(line)) throw new ForecastLineError(`${JSON.stringify(line)} is not a procurement line`)
  const run = priceRunLine(line)
  if (!hasPriceRun(run)) throw new ForecastLineError(`${line} has no listed future: no price forecast (a cost build-up applies)`)
  return run
}

/** The live origin due on `asOf`: the last calendar day of the month before asOf's month (an origin closes a month that has ended). PURE. */
export function dueOrigin(asOf: string): string {
  return monthEnd(addMonths(monthOf(asOf), -1))
}

// ---------------------------------------------------------------------------
// Seams
// ---------------------------------------------------------------------------

export type PipelineProgress = (fraction: number, message: string) => void

export interface ForecastDeps {
  /** Runs `ml/procurement/run.py <args>`; resolves with the RESULT path (runProcPipeline). */
  pipeline: (args: string[], onProgress: PipelineProgress, opts?: { timeoutMs?: number }) => Promise<string>
  /** The interpreter a run records before its RESULT names one; null when none resolves (the pipeline then says why). */
  interpreter: () => Promise<string | null>
  /** Writes the hand-off folder of a line (exportForecastInputs). */
  exportInputs: (line: ProcCommodityId, dir: string, opts: { asOf: string }) => ForecastExport | Promise<ForecastExport>
  /** The hand-off folder of a line (procDataDir). */
  dataDir: (line: ProcCommodityId) => string
}

const REAL_DEPS: ForecastDeps = {
  pipeline: (args, onProgress, opts) => runProcPipeline(args, onProgress, opts),
  interpreter: async () => (await resolveProcPython())?.python ?? null,
  exportInputs: (line, dir, opts) => exportForecastInputs(line, dir, opts),
  dataDir: (line) => procDataDir(line),
}

let testDeps: Partial<ForecastDeps> | null = null

/** Tests only: the deps every call uses unless it passes its own (null restores the real ones). */
export function __setForecastDepsForTests(deps: Partial<ForecastDeps> | null): void {
  testDeps = deps
}

const depsOf = (given?: Partial<ForecastDeps>): ForecastDeps => ({ ...REAL_DEPS, ...testDeps, ...given })

// ---------------------------------------------------------------------------
// The hand-off folder lock (header): one command per folder, across processes
// ---------------------------------------------------------------------------

/** The lock file a command holds in its hand-off folder while it exports, runs Python and stores (header). */
export const FOLDER_LOCK_FILE = '.forecast.lock'

/** A hand-off folder whose lock a live process holds: the command is refused before it exports or opens a run (header). */
export class ForecastFolderBusyError extends JobBusyError {}

interface FolderLock {
  pid: number
  token: string
  command: string
  startedAt: string
}

type LockRead = { state: 'missing' } | { state: 'unreadable' } | { state: 'held'; lock: FolderLock }

function readFolderLock(path: string): LockRead {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable' }
  }
  try {
    const x = JSON.parse(text) as Partial<FolderLock>
    if (typeof x.pid !== 'number' || typeof x.token !== 'string') return { state: 'unreadable' }
    return { state: 'held', lock: { pid: x.pid, token: x.token, command: String(x.command ?? 'a forecast command'), startedAt: String(x.startedAt ?? '?') } }
  } catch {
    // Also what a reader sees in the instant between the holder's create and its write.
    return { state: 'unreadable' }
  }
}

/** True while `pid` names a running process: signal 0 only tests it (ESRCH: no such process; EPERM: it exists under another user). */
function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Remove a lock whose process has exited. It is renamed aside first and checked: when another
 * process cleared it and took the folder in between, the lock moved aside is that process's live
 * one and is linked back (unless a newer lock is already in place).
 */
function clearDeadLock(path: string, dead: FolderLock): void {
  const aside = `${path}.${randomBytes(6).toString('hex')}.cleared`
  try {
    renameSync(path, aside)
  } catch {
    return // gone already: released, or cleared by another process
  }
  const moved = readFolderLock(aside)
  if (!(moved.state === 'held' && moved.lock.token === dead.token)) {
    try {
      linkSync(aside, path)
    } catch {
      // a newer lock is in place
    }
  }
  rmSync(aside, { force: true })
}

/**
 * Take the lock of a hand-off folder for `command` (header), creating the folder; returns the
 * release. Throws ForecastFolderBusyError while a live process holds it (or its file cannot be
 * read), naming the process and the file.
 */
function acquireFolderLock(dir: string, command: string): () => void {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, FOLDER_LOCK_FILE)
  const mine: FolderLock = { pid: process.pid, token: randomBytes(8).toString('hex'), command, startedAt: new Date().toISOString() }
  const busy = (who: string): ForecastFolderBusyError =>
    new ForecastFolderBusyError(`the hand-off folder ${dir} is in use by ${who}; run the ${command} again once it has finished (if no forecast command or job is running, delete ${path})`)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // 'wx': created only when absent; written and closed at once (no descriptor stays open).
      writeFileSync(path, `${JSON.stringify(mine)}\n`, { flag: 'wx' })
      // Best effort, never a throw that would replace the command's own outcome: a lock that could not
      // be removed names this process, so it is cleared once the process has exited.
      return () => {
        try {
          const now = readFolderLock(path)
          if (now.state === 'held' && now.lock.token === mine.token) rmSync(path, { force: true })
        } catch {
          // left for the next command to clear
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
    const held = readFolderLock(path)
    if (held.state === 'missing') continue // released in between: try again
    if (held.state === 'unreadable') throw busy(`another command (its lock file ${FOLDER_LOCK_FILE} cannot be read)`)
    if (processAlive(held.lock.pid)) throw busy(`process ${held.lock.pid} (${held.lock.command}, since ${held.lock.startedAt})`)
    clearDeadLock(path, held.lock)
  }
  throw busy('another command (its lock was taken again while this one cleared a dead one)')
}

/** Run `fn` holding the lock of `dir` (header); the lock is removed however `fn` ends. */
async function withFolderLock<T>(dir: string, command: string, fn: () => Promise<T>): Promise<T> {
  const release = acquireFolderLock(dir, command)
  try {
    return await fn()
  } finally {
    release()
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** What a service call answers for one line ('uncalibrated': a live forecast refused by the uncalibrated guard, header). */
export type ForecastOutcomeState = 'stored' | 'no_origin' | 'already_forecast' | 'waiting' | 'uncalibrated' | 'nothing_to_score' | 'failed'

export interface ForecastOutcome {
  /** The run line. */
  line: ProcCommodityId
  state: ForecastOutcomeState
  /** The run created (null when none was). */
  runId: number | null
  /** The origin forecast or due (live forecasts); null otherwise. */
  origin: string | null
  /** One sentence naming the line: the job summary's part. */
  message: string
  stored?: StoredResult
}

const noopCtx: JobContext = { progress() {}, log() {}, runId: null }
const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0)

function asOfOf(asOf: string | undefined): string {
  const d = asOf ?? todayUtc()
  if (!isCalendarDate(d)) throw new Error(`asOf must be a calendar date YYYY-MM-DD, got ${JSON.stringify(d)}`)
  return d
}

/** Progress of a step mapped onto [from, to] of the caller's bar. */
function span(ctx: JobContext, from: number, to: number): PipelineProgress {
  return (f, m) => ctx.progress(from + (to - from) * clamp01(f), m || undefined)
}

function runParams(over: Partial<ForecastParams> = {}): ForecastParams {
  return {
    horizons: HORIZONS,
    minTrainMonths: MIN_TRAIN_MONTHS,
    fixedWindowMonths: FIXED_WINDOW_MONTHS,
    methods: [...LITE_RUN_METHODS],
    refitEvery: DEFAULT_REFIT,
    bootstrapDraws: DEFAULT_BOOTSTRAP,
    budgetSec: DEFAULT_BUDGET_SEC,
    seed: DEFAULT_SEED,
    lite: true,
    ...over,
  }
}

/** Why a hand-off has no origin: the manifest's needs-96 and gap sentences (export.ts writes them whenever origins is []). PURE. */
export function noOriginReason(m: Pick<ForecastInputManifest, 'notes' | 'months'>): string {
  const why = m.notes.filter((n) => n.startsWith(`needs ${MIN_TRAIN_MONTHS} months`) || /gap months? inside the series/.test(n))
  if (why.length > 0) return why.join('; ')
  return m.months === 0 ? 'no target series: no complete month of contract bars is stored' : `no origin in a series of ${m.months} months`
}

/** sha256 over the six hand-off files (name, bytes) in FORECAST_FILES order: the inputHash of a vintage. */
function inputHashOf(exp: ForecastExport): string {
  const h = createHash('sha256')
  for (const key of Object.keys(FORECAST_FILES) as ForecastFileKey[]) {
    h.update(`${FORECAST_FILES[key]}\u0000`)
    h.update(readFileSync(exp.files[key]))
    h.update('\u0000')
  }
  return `sha256:${h.digest('hex')}`
}

const VERSION_KEYS = ['python', 'numpy', 'pandas', 'scipy', 'statsmodels', 'xgboost'] as const

/** modelVersion of a method's vintages from the RESULT's env.versions and params (header). */
function modelVersionOf(json: unknown): (method: ForecastMethodId) => string {
  const doc = (json ?? {}) as { env?: { versions?: Record<string, unknown> }; params?: unknown }
  const versions = doc.env?.versions ?? {}
  const lib = VERSION_KEYS.map((k) => `${k}=${typeof versions[k] === 'string' ? versions[k] : '?'}`).join(',')
  const hash = sha256(JSON.stringify(doc.params ?? null)).slice(0, 12)
  return (method) => `${method}@lite(${lib})#${hash}`
}

function readResult(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown
}

interface ExecuteInput {
  kind: 'backtest' | 'live' | 'score'
  line: ProcCommodityId
  ctx: JobContext
  deps: ForecastDeps
  args: string[]
  manifest: ForecastInputManifest
  params: ForecastParams
  timeoutMs: number
  /** The run summary, from the validated RESULT, once its rows are stored. */
  summary: (result: ForecastResultFile, runId: number) => ForecastRunSummary
  /** Live provenance (forecast RESULTs), from the raw RESULT. */
  live?: (json: unknown) => NonNullable<StoreResultInput['live']>
  /** A refusal of the validated RESULT beyond the contract (throw): runs inside storeResult's transaction, so nothing is stored and the run fails. */
  check?: (result: ForecastResultFile) => void
}

/**
 * Open a run, run the pipeline, read its RESULT and store it (header): the pipeline's progress is
 * mapped onto 0.1–0.9 of the caller's bar. A pipeline failure or an unreadable RESULT fails the run
 * here and rethrows; a refused RESULT is failed by storeResult, which throws.
 */
async function execute(x: ExecuteInput): Promise<{ runId: number; stored: StoredResult; resultPath: string; result: ForecastResultFile }> {
  const env: ForecastRun['env'] = { interpreter: (await x.deps.interpreter()) ?? 'no interpreter resolved', mode: 'lite', versions: {} }
  const runId = createRun({ kind: x.kind, commodity: x.line, target: FORECAST_TARGET, params: x.params, manifest: x.manifest, env, jobRunId: x.ctx.runId })
  let resultPath: string
  try {
    resultPath = await x.deps.pipeline(x.args, span(x.ctx, 0.1, 0.9), { timeoutMs: x.timeoutMs })
  } catch (err) {
    failRun(runId, errorText(err))
    throw err
  }
  let json: unknown
  try {
    json = readResult(resultPath)
  } catch (err) {
    const reason = `the RESULT ${resultPath} could not be read: ${errorText(err)}`
    failRun(runId, reason)
    throw new Error(reason)
  }
  x.ctx.progress(0.92, `${x.line}: storing the RESULT`)
  // storeResult validates the RESULT before it calls the summary (inside its transaction, once the
  // rows are stored) and throws on a refusal, so past this call the JSON is a ForecastResultFile.
  // The caller's check runs there too: its throw rolls the rows back and storeResult fails the run.
  const result = json as ForecastResultFile
  const summary = (id: number): ForecastRunSummary => {
    x.check?.(result)
    return x.summary(result, id)
  }
  const stored = storeResult(runId, json, { resultPath, summary, live: x.live?.(json) })
  return { runId, stored, resultPath, result }
}

/** Distinct origins of a RESULT's points (one window). */
const originsOf = (r: ForecastResultFile, window: ForecastWindow): number => new Set(r.points.filter((p) => p.window === window).map((p) => p.origin)).size

// ---------------------------------------------------------------------------
// Backtest
// ---------------------------------------------------------------------------

export interface BacktestOptions {
  /** The export's cut (default today, UTC). */
  asOf?: string
  /** run.py --budget-sec (default 1800). */
  budgetSec?: number
  /** run.py --max-origins: the first N backtest origins only (a quick run; recorded in the params). */
  maxOrigins?: number
  /** run.py --bootstrap (default run.py's 1000). */
  bootstrap?: number
  /** The hand-off folder (default deps.dataDir(line)). */
  dir?: string
  deps?: Partial<ForecastDeps>
}

/**
 * The rolling-origin backtest of a line's price_usd run (header): export, run.py backtest, store,
 * publish the artifact, holding the folder's lock. A hand-off without an origin records a succeeded
 * run with no rows and the manifest's sentence, without Python. Throws (the run failed) when the
 * pipeline fails or the RESULT is refused; a ForecastLineError for a line without a price run; a
 * ForecastFolderBusyError, before any run or file, while another process works in the folder.
 */
export async function runBacktest(ctx: JobContext = noopCtx, line: ProcCommodityId, opts: BacktestOptions = {}): Promise<ForecastOutcome> {
  const runLine = requireRunLine(line)
  const deps = depsOf(opts.deps)
  const asOf = asOfOf(opts.asOf)
  const budgetSec = opts.budgetSec ?? DEFAULT_BUDGET_SEC
  if (!(Number.isFinite(budgetSec) && budgetSec > 0)) throw new Error(`budgetSec must be a positive number of seconds, got ${budgetSec}`)
  const dir = resolve(opts.dir ?? deps.dataDir(runLine))
  return withFolderLock(dir, `backtest of ${runLine}`, () => backtestInFolder(ctx, runLine, dir, deps, { ...opts, asOf, budgetSec }))
}

/** runBacktest under the folder's lock. */
async function backtestInFolder(ctx: JobContext, runLine: ProcCommodityId, dir: string, deps: ForecastDeps, opts: BacktestOptions & { asOf: string; budgetSec: number }): Promise<ForecastOutcome> {
  const { asOf, budgetSec } = opts
  ctx.progress(0.02, `${runLine}: exporting the hand-off as of ${asOf}`)
  const exp = await deps.exportInputs(runLine, dir, { asOf })
  const params = runParams({ budgetSec, ...(opts.bootstrap != null ? { bootstrapDraws: opts.bootstrap } : {}) })

  if (exp.manifest.origins.length === 0) {
    const reason = noOriginReason(exp.manifest)
    const runId = createRun({
      kind: 'backtest',
      commodity: runLine,
      target: FORECAST_TARGET,
      params: { ...params, methods: [] },
      manifest: exp.manifest,
      env: { interpreter: 'not started: the hand-off has no origin', mode: 'lite', versions: {} },
      jobRunId: ctx.runId,
    })
    completeRun(runId, { dataThrough: exp.manifest.dataThrough, summary: { methods: [], origins: 0, warnings: [reason], bestByBucket: {} }, resultPath: null })
    publishForecastsArtifact(asOf)
    return { line: runLine, state: 'no_origin', runId, origin: null, message: `${runLine}: ${reason} — no backtest origin (Python not started)` }
  }

  const args = ['backtest', '--data-dir', dir, '--budget-sec', String(budgetSec)]
  if (opts.maxOrigins != null) args.push('--max-origins', String(opts.maxOrigins))
  if (opts.bootstrap != null) args.push('--bootstrap', String(opts.bootstrap))
  ctx.progress(0.1, `${runLine}: backtest over ${exp.manifest.origins.length} candidate origins`)
  const { runId, stored, result } = await execute({
    kind: 'backtest',
    line: runLine,
    ctx,
    deps,
    args,
    manifest: exp.manifest,
    params,
    timeoutMs: backtestTimeoutMs(budgetSec),
    summary: (r, id) => ({ methods: r.params.methods, origins: originsOf(r, 'expanding'), warnings: r.warnings, bestByBucket: Object.fromEntries(gateByBucket(id).map((g) => [g.bucket, g.promoted])) }),
  })
  publishForecastsArtifact(asOf)
  const scored = scoredOriginsAt(runId)
  const promoted = gateByHorizon(runId).filter((g) => g.promoted !== 'futures').map((g) => `h${g.horizon} ${g.promoted}`)
  ctx.progress(1, `${runLine}: backtest stored`)
  return {
    line: runLine,
    state: 'stored',
    runId,
    origin: null,
    stored,
    message:
      `${runLine}: backtest run ${runId} — ${originsOf(result, 'expanding')} origins, ${scored} scored at h${RELIABILITY_HORIZON}` +
      (scored < MIN_SCORED_ORIGINS ? ` (track record building: ${MIN_SCORED_ORIGINS} needed)` : '') +
      `; ${promoted.length ? `passed the gate: ${promoted.join(', ')}` : 'the futures benchmark wins at every horizon'}` +
      (result.warnings.length ? `; ${result.warnings.length} warning(s)` : ''),
  }
}

// ---------------------------------------------------------------------------
// Live forecast
// ---------------------------------------------------------------------------

export interface LiveForecastOptions {
  /** The as-of (default today, UTC): the origin due is the last day of the month before it. */
  asOf?: string
  /** Forecast again an origin already forecast (a new run; every vintage already stored is kept, the first vintage stays). */
  force?: boolean
  /**
   * Store the models' own bands when no calibrated backtest hands its conformal state over (the
   * Stage 8 behaviour). Without it such a forecast is refused: state 'uncalibrated', nothing stored,
   * the month left open (the uncalibrated guard, header).
   */
  uncalibrated?: boolean
  dir?: string
  deps?: Partial<ForecastDeps>
}

/**
 * Where the live bands' conformal state comes from (header): the latest succeeded backtest's RESULT,
 * when its sidecar on disk is the one it stored. `path` null (the models' own bands) always comes
 * with the note that says why: the uncalibrated guard quotes it.
 */
export type CalibrationChoice =
  | {
      /** The path handed to `--calibration`. */
      path: string
      backtestRunId: number
      note: null
    }
  | {
      /** No state handed over: the models' own bands. */
      path: null
      backtestRunId: number | null
      /** Why no state is handed over. */
      note: string
    }

/** The calibration of a line's live forecast (header). Reads one file (the ~1 MB sidecar); never spawns Python. */
export function calibrationFor(line: ProcCommodityId): CalibrationChoice {
  const bt = latestRun('backtest', line, FORECAST_TARGET)
  const own = "the live bands are the models' own"
  if (!bt) return { path: null, backtestRunId: null, note: `calibration: no stored backtest — ${own}` }
  const expected = (bt.params as unknown as Record<string, unknown>).calibrationSha256
  if (bt.resultPath == null || typeof expected !== 'string' || expected === '') return { path: null, backtestRunId: bt.id, note: `calibration: backtest run ${bt.id} holds no conformal state (no backtest origin) — ${own}` }
  let actual: string | null
  try {
    actual = sha256(readFileSync(join(dirname(bt.resultPath), CALIBRATION_FILE)))
  } catch {
    actual = null
  }
  if (actual !== expected)
    return { path: null, backtestRunId: bt.id, note: `calibration: the conformal state beside backtest run ${bt.id}'s RESULT is ${actual == null ? 'missing' : 'not the one that run stored'} — ${own}` }
  return { path: bt.resultPath, backtestRunId: bt.id, note: null }
}

/** The newest origin forecast for a line: the later of its gate setting and its newest live vintage; null before the first. */
function newestForecastOrigin(runLine: ProcCommodityId): string | null {
  const gate = getSetting<unknown>(lastOriginKey(runLine), null)
  const live = latestLiveOrigin(runLine, FORECAST_TARGET)
  const known = [gate, live].filter((x): x is string => typeof x === 'string' && x !== '')
  return known.length === 0 ? null : known.reduce((a, b) => (b > a ? b : a))
}

/**
 * The monthly gate (header): 'already forecast' when the newest origin forecast is the due one
 * (unless forced) or a later one (forced included: a past origin is never forecast); null when the
 * due origin may run.
 */
function gateAnswer(runLine: ProcCommodityId, due: string, force: boolean): ForecastOutcome | null {
  const newest = newestForecastOrigin(runLine)
  if (newest == null || newest < due || (newest === due && force)) return null
  const later = newest > due ? ` — the due origin ${due} is older and is never forecast late (a vintage is never backdated${force ? ', force included' : ''})` : ''
  return { line: runLine, state: 'already_forecast', runId: null, origin: newest, message: `${runLine}: already forecast for ${newest}${later}` }
}

/**
 * The sentence of a live forecast the uncalibrated guard refuses (header): why, and the two ways out
 * (a calibrated backtest before the as-of's month ends, or uncalibrated=yes). PURE.
 */
export function uncalibratedMessage(runLine: ProcCommodityId, note: string, asOf: string, origin: string): string {
  return (
    `${runLine}: not forecast — ${note}; a live vintage is never backdated, so store a calibrated backtest (npm run proc:backtest -- line=${runLine}) ` +
    `and forecast by ${monthEnd(monthOf(asOf))}, or the ${origin} origin is lost for good ` +
    `(npm run proc:forecast -- line=${runLine} uncalibrated=yes stores the models' own bands for good instead)`
  )
}

/**
 * The monthly live forecast of a line (header): the gate, then under the folder's lock the gate
 * again (another process may have closed the month meanwhile), the export, the no-origin and waiting
 * states, the uncalibrated guard (refused unless `opts.uncalibrated`), then run.py forecast at the due
 * origin, calibrated by the latest backtest, stored as immutable vintages (every point must sit at
 * that origin); the gate is set and the artifact published. Throws (the run failed) when the
 * pipeline fails or the RESULT is refused; a ForecastLineError for a line without a price run; a
 * ForecastFolderBusyError, before any run or file, while another process works in the folder.
 */
export async function runLiveForecast(ctx: JobContext = noopCtx, line: ProcCommodityId, opts: LiveForecastOptions = {}): Promise<ForecastOutcome> {
  const runLine = requireRunLine(line)
  const deps = depsOf(opts.deps)
  const asOf = asOfOf(opts.asOf)
  const due = dueOrigin(asOf)
  const force = opts.force === true
  const uncalibrated = opts.uncalibrated === true
  const gated = gateAnswer(runLine, due, force)
  if (gated) return gated
  const dir = resolve(opts.dir ?? deps.dataDir(runLine))
  return withFolderLock(dir, `live forecast of ${runLine}`, async () => gateAnswer(runLine, due, force) ?? liveInFolder(ctx, runLine, dir, deps, asOf, due, uncalibrated))
}

/** runLiveForecast under the folder's lock, once the gate has let the due origin through. */
async function liveInFolder(ctx: JobContext, runLine: ProcCommodityId, dir: string, deps: ForecastDeps, asOf: string, due: string, uncalibrated: boolean): Promise<ForecastOutcome> {
  const key = lastOriginKey(runLine)
  ctx.progress(0.02, `${runLine}: exporting the hand-off as of ${asOf}`)
  const exp = await deps.exportInputs(runLine, dir, { asOf })
  if (exp.manifest.origins.length === 0) return { line: runLine, state: 'no_origin', runId: null, origin: null, message: `${runLine}: ${noOriginReason(exp.manifest)} — no live forecast` }
  const origin = exp.manifest.origins[exp.manifest.origins.length - 1]
  if (origin < due) {
    const { root } = targetRootOf(runLine)
    return {
      line: runLine,
      state: 'waiting',
      runId: null,
      origin: due,
      message: `${runLine}: waiting for settles through ${due} (the newest complete target month is ${origin.slice(0, 7)}; a month counts once a ${root} bar dated after its last day is stored)`,
    }
  }

  const calibration = calibrationFor(runLine)
  // The uncalibrated guard (header): no run row, nothing stored, the gate not set — the month stays open.
  if (calibration.path == null && !uncalibrated) return { line: runLine, state: 'uncalibrated', runId: null, origin, message: uncalibratedMessage(runLine, calibration.note, asOf, origin) }
  const inputHash = inputHashOf(exp)
  const args = ['forecast', '--data-dir', dir, '--origin', origin, ...(calibration.path ? ['--calibration', calibration.path] : [])]
  // What the run is asked (the RESULT's params echo replaces it): run.py's defaults, the origin and the calibration handed over.
  const params = { ...runParams(), origin, calibration: calibration.path }
  ctx.progress(0.1, `${runLine}: live forecast for ${origin}`)
  const { runId, stored } = await execute({
    kind: 'live',
    line: runLine,
    ctx,
    deps,
    args,
    manifest: exp.manifest,
    params,
    timeoutMs: FORECAST_TIMEOUT_MS,
    summary: (r) => ({ methods: r.params.methods, origins: originsOf(r, 'live'), warnings: [...r.warnings, ...(calibration.note ? [calibration.note] : [])], bestByBucket: {} }),
    live: (json) => ({ modelVersion: modelVersionOf(json), inputHash }),
    check: (r) => {
      // Vintages are permanent and the gate closes the origin asked: a point at any other origin is refused, never stored
      // (the contract already holds a forecast RESULT to 'live' points).
      const off = r.points.filter((p) => p.origin !== origin)
      if (off.length > 0) {
        const where = [...new Set(off.map((p) => p.origin))].sort().join(', ')
        throw new Error(`the forecast RESULT holds ${off.length} point(s) at another origin than the one asked, ${origin}: ${where} — nothing stored, the month stays open`)
      }
    },
  })
  const { inserted, ignored } = stored.live
  // The gate closes the month only when the origin holds vintages (a RESULT with no point leaves it open for the next run), and never moves back.
  if (inserted + ignored > 0) {
    const current = getSetting<unknown>(key, null)
    if (typeof current !== 'string' || current < origin) setSetting(key, origin)
  }
  publishForecastsArtifact(asOf)
  ctx.progress(1, `${runLine}: live vintages stored`)
  return {
    line: runLine,
    state: 'stored',
    runId,
    origin,
    stored,
    message:
      `${runLine}: live forecast for ${origin} (run ${runId}) — ${inserted} vintage(s) stored` +
      (ignored ? `, ${ignored} already stored for that origin (the first vintage stays)` : '') +
      (inserted + ignored === 0 ? ' (the RESULT held no point: the month stays open)' : '') +
      (calibration.note ? `; ${calibration.note}` : ''),
  }
}

// ---------------------------------------------------------------------------
// Live scoring
// ---------------------------------------------------------------------------

export interface ScoreOptions {
  /** The actuals' cut (default today, UTC). */
  asOf?: string
  /** Lines to score (mapped through priceRunLine); default priceRunLines(). */
  lines?: readonly ProcCommodityId[]
  /** The hand-off folder per line (default deps.dataDir). */
  dirFor?: (line: ProcCommodityId) => string
  deps?: Partial<ForecastDeps>
}

export interface ScoreOutcome {
  asOf: string
  actuals: ActualsReport
  lines: ForecastOutcome[]
  message: string
}

/**
 * Score the live vintages whose target month ended (header): computeActuals, then per line the due
 * vintages through run.py score, stored with storeResult (one 'score' run per line with something
 * due). A line that fails is reported and the others still run; the artifact is published at the
 * end. Never throws for a line's failure (the outcome says 'failed'); throws on a bad as-of.
 */
export async function scoreLive(ctx: JobContext = noopCtx, opts: ScoreOptions = {}): Promise<ScoreOutcome> {
  const deps = depsOf(opts.deps)
  const asOf = asOfOf(opts.asOf)
  const lines = opts.lines ? [...new Set(opts.lines.map((l) => requireRunLine(l)))] : priceRunLines()
  ctx.progress(0.02, `actuals as of ${asOf}`)
  const actuals = computeActuals({ asOf, lines })
  const outcomes: ForecastOutcome[] = []
  for (const [i, line] of lines.entries()) {
    const lineCtx: JobContext = { ...ctx, progress: (f, m) => ctx.progress(0.1 + (0.85 * (i + clamp01(f))) / lines.length, m) }
    try {
      outcomes.push(await scoreLine(lineCtx, line, asOf, deps, opts.dirFor))
    } catch (err) {
      outcomes.push({ line, state: 'failed', runId: null, origin: null, message: `${line}: scoring failed — ${errorText(err)}` })
    }
  }
  publishForecastsArtifact(asOf)
  ctx.progress(1, 'live scores stored')
  const written = actuals.inserted + actuals.updated
  return { asOf, actuals, lines: outcomes, message: [`actuals ${written} written (${actuals.inserted} new, ${actuals.updated} revised)`, ...outcomes.map((o) => o.message)].join(' · ') }
}

const nothingToScore = (line: ProcCommodityId): ForecastOutcome => ({ line, state: 'nothing_to_score', runId: null, origin: null, message: `${line}: no live vintage due for scoring` })

/** One line's live scoring: nothing due answers at once; otherwise the due vintages are read again under the folder's lock (another process may have scored them). */
async function scoreLine(ctx: JobContext, line: ProcCommodityId, asOf: string, deps: ForecastDeps, dirFor?: (line: ProcCommodityId) => string): Promise<ForecastOutcome> {
  if (unscoredLive({ commodity: line, target: FORECAST_TARGET }).length === 0) return nothingToScore(line)
  const dir = resolve(dirFor?.(line) ?? deps.dataDir(line))
  return withFolderLock(dir, `live scoring of ${line}`, async () => {
    const due = unscoredLive({ commodity: line, target: FORECAST_TARGET })
    return due.length === 0 ? nothingToScore(line) : scoreInFolder(ctx, line, asOf, deps, dir, due)
  })
}

/** scoreLine under the folder's lock. */
async function scoreInFolder(ctx: JobContext, line: ProcCommodityId, asOf: string, deps: ForecastDeps, dir: string, due: UnscoredLive[]): Promise<ForecastOutcome> {
  ctx.progress(0.05, `${line}: exporting ${due.length} vintage(s) to score`)
  const exp = await deps.exportInputs(line, dir, { asOf })
  const months = new Set(due.map((v) => v.targetMonth))
  const stored = readActuals(line, FORECAST_TARGET).filter((a) => months.has(a.month))
  exportScoreInputs(line, due, stored, dir)
  const methods = [...new Set(due.map((v) => v.method))]
  const { runId, stored: result } = await execute({
    kind: 'score',
    line,
    ctx,
    deps,
    args: ['score', '--data-dir', dir],
    manifest: exp.manifest,
    params: runParams({ methods }),
    timeoutMs: SCORE_TIMEOUT_MS,
    summary: (r) => ({ methods: r.params.methods, origins: new Set(due.map((v) => v.origin)).size, warnings: r.warnings, bestByBucket: {} }),
  })
  const { inserted, updated } = result.liveScores
  return {
    line,
    state: 'stored',
    runId,
    origin: null,
    stored: result,
    message: `${line}: ${inserted + updated} live vintage(s) scored (run ${runId})${updated ? `, ${updated} of them again on a revised actual` : ''}`,
  }
}

// ---------------------------------------------------------------------------
// Read models shared by the artifact, the overview and the forecast router
// ---------------------------------------------------------------------------

/** Origins scored at horizon `h` of a backtest run (header): the ensemble's rmse n, else the futures benchmark's; 0 without rows. */
export function scoredOriginsAt(runId: number, h: number = RELIABILITY_HORIZON, window: ForecastWindow = 'expanding'): number {
  const rows = readScores(runId, { method: ['ensemble', 'futures'], window, horizon: h, metric: 'rmse', regime: null })
  return (rows.find((r) => r.method === 'ensemble') ?? rows.find((r) => r.method === 'futures'))?.n ?? 0
}

/** A line's forecast state from its latest succeeded backtest (header). */
export interface LineForecastState {
  line: ProcCommodityId
  backtest: ForecastRunRecord | null
  /** The backtest holds score rows (false for a no-origin run). */
  scored: boolean
  scoredOrigins: number
  /** Why there is no scorecard; null when there is one. */
  note: string | null
}

export function lineForecastState(line: ProcCommodityId): LineForecastState {
  if (!hasPriceRun(line)) return { line, backtest: null, scored: false, scoredOrigins: 0, note: `${line} has no listed future: no price forecast (a cost build-up applies)` }
  const backtest = latestRun('backtest', line, FORECAST_TARGET)
  if (!backtest) return { line, backtest: null, scored: false, scoredOrigins: 0, note: `no forecast backtest of ${line} yet` }
  const scored = readScores(backtest.id, { metric: 'rmse', window: 'expanding', horizon: RELIABILITY_HORIZON, regime: null }).length > 0
  if (!scored) return { line, backtest, scored, scoredOrigins: 0, note: noOriginWarning(backtest.summary?.warnings) ?? `backtest run ${backtest.id} holds no scored origin` }
  return { line, backtest, scored, scoredOrigins: scoredOriginsAt(backtest.id), note: null }
}

/** The artifact entry of one line (ProcurementForecastLite). */
function forecastLite(line: ProcCommodityId): ProcurementForecastLite {
  const s = lineForecastState(line)
  const gate = s.backtest && s.scored ? gateByHorizon(s.backtest.id) : []
  const run = hasPriceRun(line)
  return {
    line,
    target: FORECAST_TARGET,
    backtestRunId: s.backtest?.id ?? null,
    dataThrough: s.backtest?.dataThrough ?? null,
    scoredOrigins: s.scoredOrigins,
    // A line without a listed future never builds a track record: its note says why instead.
    trackRecordBuilding: run && s.scoredOrigins < MIN_SCORED_ORIGINS,
    promoted: Object.fromEntries(gate.map((g) => [g.horizon, g.promoted])),
    validation: Object.fromEntries(gate.map((g) => [g.horizon, g.status])),
    liveOrigin: run ? latestLiveOrigin(line, FORECAST_TARGET) : null,
    liveScored: run ? readLiveScores({ commodity: line, target: FORECAST_TARGET }).length : 0,
    note: s.note,
  }
}

/** The procurement:forecasts artifact from the stored runs: one entry per asset of FORECAST_LINE_BY_ASSET (header). Reads only. */
export function buildForecastsArtifact(asOf: string = todayUtc()): ProcurementForecastsLite {
  const byAsset: ProcurementForecastsLite['byAsset'] = {}
  for (const [asset, line] of Object.entries(FORECAST_LINE_BY_ASSET) as [AssetId, ProcCommodityId][]) byAsset[asset] = forecastLite(priceRunLine(line))
  return { asOf, byAsset }
}

/** Rebuild and write the procurement:forecasts artifact (header); returns what was written. */
export function publishForecastsArtifact(asOf?: string): ProcurementForecastsLite {
  const lite = buildForecastsArtifact(asOf)
  writeArtifact(ARTIFACTS.procurementForecasts, lite)
  return lite
}

/** GET /overview's forecastSkill: one row per price-run line. */
export interface ForecastSkillLine {
  line: ProcCommodityId
  /** The latest succeeded backtest; null before the first. */
  runId: number | null
  /** Origins scored at RELIABILITY_HORIZON in that backtest. */
  scoredOrigins: number
  ready: boolean
  /** Why the line has no scorecard; null when it has one. */
  note: string | null
}

export interface ForecastSkillSummary {
  /** The most origins any line's latest backtest scored at RELIABILITY_HORIZON. */
  scoredOrigins: number
  /** scoredOrigins reaches MIN_SCORED_ORIGINS: at least one line's scorecard can be read. */
  ready: boolean
  note: string
  byLine: ForecastSkillLine[]
}

/** The forecast skill of the domain summary (GET /overview): reads the stored runs only, never Python. */
export function forecastSkillSummary(): ForecastSkillSummary {
  const byLine: ForecastSkillLine[] = priceRunLines().map((line) => {
    const s = lineForecastState(line)
    return { line, runId: s.backtest?.id ?? null, scoredOrigins: s.scoredOrigins, ready: s.scoredOrigins >= MIN_SCORED_ORIGINS, note: s.note }
  })
  const scoredOrigins = Math.max(0, ...byLine.map((l) => l.scoredOrigins))
  const ready = scoredOrigins >= MIN_SCORED_ORIGINS
  const note = byLine.every((l) => l.runId == null)
    ? 'No forecast backtest yet: run procurement.backtest (Data Center → Jobs) or npm run proc:backtest'
    : `Origins scored ${RELIABILITY_HORIZON} months ahead in the latest backtest of each line: ` +
      byLine.map((l) => (l.runId != null && l.note == null ? `${l.line} ${l.scoredOrigins}` : `${l.line} — ${l.note}`)).join(' · ') +
      (ready ? '' : ` (track record building: a scorecard needs ${MIN_SCORED_ORIGINS})`)
  return { scoredOrigins, ready, note, byLine }
}
